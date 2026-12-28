/**
 * Spec 264 — whose on/off an equipment reads.
 *
 * Every relay and every appliance reports `on_off_state`. A washer, a TV or an
 * air conditioner is often bound with the plug or the clamp that meters it: the
 * relay of that plug says the socket is live, not that the machine is on, and
 * its order cuts the mains.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import { pointsOf } from "./binding-lookup.js";
import { METERING_CATEGORIES } from "./constants.js";
import { isCycleMachine, isCycleMachineDevice } from "./cycle-machine-contract.js";
import { isLight } from "./light-modules.js";
import { isMediaPlayerDevice } from "./media-player-contract.js";
import { isThermostatDevice } from "./thermostat-contract.js";
import type {
  DataBindingWithValue,
  DataCategory,
  OrderBindingWithDetails,
  OrderCategory,
} from "./types.js";

interface Point {
  category?: string | null;
}
interface Described {
  data: readonly Point[];
  orders?: readonly Point[];
}

/** Whether something switches the device: a plug takes an order, a dryer's reading does not. */
const isSwitched = ({ orders = [] }: Described): boolean =>
  orders.some((o) => o.category === "toggle_power");
/** Whether the device looks like the plug: it measures what goes through it. */
const isMetered = ({ data }: Described): boolean =>
  data.some((d) => METERING_CATEGORIES.has(d.category as DataCategory));

const isMachine = (d: Described) => isCycleMachineDevice(d.data);
const isPlayer = (d: Described) => isMediaPlayerDevice(d.data, d.orders ?? []);
const isThermostat = (d: Described) => isThermostatDevice(d.data, d.orders ?? []);

/** Whether a device is itself a machine, a player or a thermostat, so no plain relay. */
export function hasOwnOnOff(device: Described): boolean {
  return isMachine(device) || isPlayer(device) || isThermostat(device);
}

/**
 * Whether the on/off of `device` is the equipment's. `devices` are all those
 * bound on it. A machine or a player that has nothing but its on/off is
 * accepted when no other device is one, and when it does not look like the
 * plug: a machine takes no order, a player measures nothing. A player that is
 * only a plug is switched by that plug.
 */
export function bindsOnOffOf(
  type: string,
  device: Described,
  devices: readonly Described[],
): boolean {
  if (isCycleMachine(type)) {
    return isMachine(device) || (!devices.some(isMachine) && !isSwitched(device));
  }
  if (type === "thermostat") return isThermostat(device);
  if (type === "media_player") {
    if (isPlayer(device)) return true;
    if (devices.some(isPlayer) || !isSwitched(device)) return false;
    return !isMetered(device) || devices.filter(isSwitched).every(isMetered);
  }
  return true;
}

/** The types often bound with the plug that meters them, and switched by an order of their own. */
const SWITCHED_BESIDE_A_PLUG: readonly string[] = ["thermostat", "media_player"];

/**
 * The orders bound on an equipment, the relay of a plug beside it without its
 * category: still there, still sent by its alias, but nobody who looks for the
 * equipment's on/off finds the switch of its mains. When no device is known as
 * the equipment's own, nothing says which one is the plug: all are left as is.
 *
 * `unboundOrders`: the commands of a device used for its measures only (spec
 * 263). They are not bound, and still say that this device is the TV.
 */
export function withoutPlugRelay<O extends { category?: string; deviceId: string }>(
  type: string,
  orders: O[],
  readings: () => readonly (Point & { deviceId: string })[],
  unboundOrders: () => readonly (Point & { deviceId: string })[] = () => [],
): O[] {
  if (!SWITCHED_BESIDE_A_PLUG.includes(type)) return orders;
  if (!orders.some((o) => o.category === "toggle_power")) return orders;
  const data = readings();
  const known = [...orders, ...unboundOrders()];
  const devices = [...new Set([...known, ...data].map((p) => p.deviceId))].map((id) => ({
    id,
    data: data.filter((d) => d.deviceId === id),
    orders: known.filter((o) => o.deviceId === id),
  }));
  const own = new Set(devices.filter((d) => bindsOnOffOf(type, d, devices)).map((d) => d.id));
  if (own.size === 0) return orders;
  return orders.map((o) =>
    o.category === "toggle_power" && !own.has(o.deviceId) ? { ...o, category: undefined } : o,
  );
}

/** The orders of a lamp: what takes one is a module of the light, never the plug it stands on. */
export const LAMP_ORDERS: ReadonlySet<string> = new Set<OrderCategory>([
  "set_brightness",
  "set_color",
  "set_color_temp",
]);

/**
 * Spec 266 — the orders of a light, those of the plug it stands on marked. The
 * plug is a bare relay that measures, beside a device that dims or colours, or
 * beside a relay that measures nothing. Its relay stays on, and its OFF would
 * cut a smart bulb from the mains. Relays alone that all measure, or none, are
 * all modules of the light.
 *
 * `describe` is asked of the device itself: a light is bound to the switch of
 * the plug, not to its power. Nothing else changes: the order keeps its
 * category, and zone orders and intents send it as before.
 */
export function markPlugOrders<O extends { category?: string; deviceId: string }>(
  type: string,
  orders: O[],
  describe: (deviceId: string) => { measures: boolean; dims: boolean },
): (O & { ofPlug?: true })[] {
  if (!isLight(type)) return orders;
  const ids = [...new Set(orders.map((o) => o.deviceId))];
  if (ids.length < 2) return orders;
  const devices = ids.map((id) => ({ id, ...describe(id) }));
  const relays = devices.filter((d) => !d.dims);
  if (relays.length === devices.length && relays.every((d) => d.measures)) return orders;
  const plugs = new Set(relays.filter((d) => d.measures).map((d) => d.id));
  return orders.map((o) =>
    o.category === "toggle_power" && plugs.has(o.deviceId) ? { ...o, ofPlug: true } : o,
  );
}

type Reading = Pick<DataBindingWithValue, "alias" | "category" | "deviceId"> & { ofMeter?: true };

type SwitchOrder = Pick<OrderBindingWithDetails, "alias" | "category" | "deviceId">;

const isOnOff = (reading: Reading): boolean => reading.category === "on_off_state";

/**
 * Spec 266: whose on/off reading comes first. A device used for its measures
 * only (spec 263) keeps its own, and says that its socket is live. When another
 * device switches the equipment and says whether it is on, the reading of the
 * first goes last, marked. Bound under any alias, it was the first one found.
 *
 * Without such a device, or such an order, nothing moves. Nor on a machine: it
 * says itself that it runs, and an order beside it is a plug's.
 */
export function ownOnOffFirst<R extends Reading>(
  type: string,
  readings: R[],
  isMeasuresOnly: (deviceId: string) => boolean,
  orders: () => readonly SwitchOrder[],
): (R & { ofMeter?: true })[] {
  const ofMeter = (r: R) => isOnOff(r) && isMeasuresOnly(r.deviceId);
  if (isCycleMachine(type) || !readings.some(ofMeter)) return readings;
  // Beside a player or a thermostat, an order named `state` may be the plug's.
  const aliases = SWITCHED_BESIDE_A_PLUG.includes(type) ? [] : ["state"];
  const switches = pointsOf<OrderCategory, SwitchOrder>(orders(), {
    categories: ["toggle_power"],
    aliases,
  });
  if (!readings.some((r) => isOnOff(r) && switches.some((o) => o.deviceId === r.deviceId))) {
    return readings;
  }
  return [
    ...readings.filter((r) => !ofMeter(r)),
    ...readings.filter(ofMeter).map((r) => ({ ...r, ofMeter: true as const })),
  ];
}

/** The reading named `state`, or the equipment's own on/off when that one is its meter's. */
export function stateReading<R extends Reading>(readings: readonly R[]): R | undefined {
  const named = readings.find((r) => r.alias === "state");
  return named?.ofMeter ? readings.find(isOnOff) : named;
}

/**
 * The alias of a plug's relay bound beside the equipment. On a player, `state`
 * is its own order, bound or not: a mode or a button that names it must never
 * cut the mains.
 */
export function plugRelayAlias(type: string): string {
  return type === "media_player" ? "state_2" : "state";
}

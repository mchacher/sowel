/**
 * Spec 266 — a light bound to several modules is one light: on when one of them
 * is, and driven whole.
 *
 * A module is a device's order, one per alias. Left out: the relay of the plug
 * that meters the light (`ofPlug`, see `own-on-off.ts`), and a device its
 * integration no longer announces (spec 265), as in the zone orders.
 *
 * Below two modules, or when that plug is the light's first switch,
 * everything here gives today's single send or no answer, and the caller keeps
 * its own rule: a plug that is off could not be turned on again from the button
 * if the button stopped driving it.
 *
 * Pure TypeScript, no backend dependency: the UI bundles it directly.
 */

import { brightnessScale } from "./brightness.js";
import type { DataBindingWithValue, OrderBindingWithDetails, OrderCategory } from "./types.js";

const LIGHT_TYPES: readonly string[] = ["light_onoff", "light_dimmable", "light_color"];

export const isLight = (type: string): boolean => LIGHT_TYPES.includes(type);

type Order = Pick<
  OrderBindingWithDetails,
  "alias" | "category" | "deviceId" | "key" | "type" | "enumValues" | "min" | "max"
> & { ofPlug?: true; missing?: string };

export interface ModularLight {
  type: string;
  orderBindings: readonly Order[];
  dataBindings: readonly Pick<DataBindingWithValue, "category" | "deviceId" | "key" | "value">[];
  statusReason?: { offlineDeviceIds?: string[] } | null;
}

export interface Send {
  alias: string;
  value: unknown;
}

function modulesOf(light: ModularLight, category: OrderCategory): Order[] {
  if (!isLight(light.type)) return [];
  if (light.orderBindings.find((o) => o.category === "toggle_power")?.ofPlug) return [];
  const aliases = new Set<string>();
  const modules = light.orderBindings.filter(
    (o) => o.category === category && !o.ofPlug && !aliases.has(o.alias) && aliases.add(o.alias),
  );
  return modules.length > 1 ? modules.filter((o) => o.missing !== "device") : [];
}

/**
 * What switches the light: `first`, the send of the caller, and the same target
 * to every other module, in its own word. When the device of `first` is gone, the
 * other modules alone.
 *
 * An OFF ends with `first`: a recipe that follows this one reading then finds
 * the others off already.
 */
export function switchSends(light: ModularLight, first: Send, on: boolean): Send[] {
  const modules = modulesOf(light, "toggle_power");
  if (modules.length === 0) return [first];
  const word = on ? "ON" : "OFF";
  const others = modules
    .filter((o) => o.alias !== first.alias)
    .map((o) => ({
      alias: o.alias,
      value: o.enumValues?.find((v) => String(v).toUpperCase() === word) ?? word,
    }));
  if (others.length === modules.length) return others;
  return on ? [first, ...others] : [...others, first];
}

/**
 * What dims the light: `first`, on the scale of its own dimmer, and the same
 * share of its own scale to every other one. A level above the minimum never
 * becomes the minimum: a dimmed light does not go out.
 */
export function dimmerSends(light: ModularLight, first: Send): Send[] {
  const modules = modulesOf(light, "set_brightness").filter((o) => o.type === "number");
  const { value } = first;
  if (modules.length === 0 || typeof value !== "number") return [first];
  const from = brightnessScale(light.orderBindings.find((o) => o.alias === first.alias));
  const share = Math.min(1, Math.max(0, (value - from.min) / (from.max - from.min)));
  return modules.map((o) => {
    if (o.alias === first.alias) return first;
    const { min, max } = brightnessScale(o);
    const level = Math.round(min + share * (max - min));
    return { alias: o.alias, value: share > 0 ? Math.max(min + 1, level) : level };
  });
}

const saysOn = (value: unknown): boolean =>
  value === true || value === 1 || String(value).toUpperCase() === "ON";

/**
 * Whether one module is on. `undefined` below two modules, or when none has a
 * reading. An offline module does not count, unless all are: frozen on ON, it
 * would keep the light on, and its button could only send OFF.
 */
export function lightIsOn(light: ModularLight): boolean | undefined {
  const { dataBindings } = light;
  const readings = modulesOf(light, "toggle_power").flatMap(({ deviceId, key }) => {
    const own = dataBindings.filter((d) => d.deviceId === deviceId);
    const same = own.filter((d) => d.key === key);
    if (same.length > 0) return same;
    // Some name the reading otherwise. Two of them would not say which is this channel's.
    const states = own.filter((d) => d.category === "on_off_state");
    return states.length === 1 ? states : [];
  });
  if (readings.length === 0) return undefined;
  const offline = light.statusReason?.offlineDeviceIds ?? [];
  const live = readings.filter((d) => !offline.includes(d.deviceId));
  return (live.length > 0 ? live : readings).some((d) => saysOn(d.value));
}
